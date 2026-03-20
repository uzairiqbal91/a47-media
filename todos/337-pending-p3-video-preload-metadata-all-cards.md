---
status: pending
priority: p3
issue_id: "337"
tags: [code-review, performance]
dependencies: []
---

# Video `preload="metadata"` on All Completed Cards

## Problem Statement

`CompletedCard` in `VideoCard.tsx` uses `<video preload="metadata">` for every completed video in the grid. With 50 videos, this triggers 50 concurrent HTTP range requests on page load, saturating the browser's connection pool.

## Proposed Solutions

Use `preload="none"` by default. Add `IntersectionObserver` to switch to `preload="metadata"` when the card enters the viewport, or use a `poster` attribute with a thumbnail image.

## Technical Details

- **File**: `src/components/ai-videos/VideoCard.tsx:169`

## Acceptance Criteria

- [ ] Videos don't preload metadata until visible or interacted with

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-20 | Created from PR #134 code review | |
