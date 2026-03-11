---
status: pending
priority: p3
issue_id: "201"
tags: [code-review, ai-videos, pr-105]
dependencies: []
---

# Quantity Stored Per-Row in Options JSON

## Problem Statement

`route.ts` line 161 stores `options: safeOptions` which includes `quantity`. Each of 4 rows stores `quantity: 4`, which is misleading — a single row represents one video, not four. The quantity is a batch-level concern.

## Proposed Solutions

Strip quantity before DB insert: `const { quantity: _, ...dbOptions } = safeOptions`

- **Effort**: Small
- **Risk**: Low
