---
status: pending
priority: p3
issue_id: "202"
tags: [code-review, ai-videos, pr-105]
dependencies: ["189"]
---

# Pending Rows Skip Poll Resume on Page Mount

## Problem Statement

`AiVideoStudio.tsx` line 98 filters `initialVideos` for `status === 'processing'` only. With the insert-first pattern, rows may briefly be `pending` during the submit phase. If the page loads during that window, those rows won't resume polling and get stuck in shimmer state.

## Proposed Solutions

Widen the filter: `['pending', 'processing'].includes(v.status)`

- **Effort**: Small
- **Risk**: Low
