---
status: pending
priority: p3
issue_id: "205"
tags: [code-review, performance, ai-videos, pr-105]
dependencies: []
---

# Multiple 1-Second Timers for Processing Cards

## Problem Statement

Each processing `VideoCard` creates its own `setInterval` at 1s intervals for the elapsed timer. With quantity=4 x 2 batches, that's 8 timers each triggering re-renders. Could consolidate to a single parent-level timer.

## Proposed Solutions

Lift elapsed timer to parent as a shared tick counter passed via prop. Or accept as-is with a comment noting the max ~8 concurrent timers constraint.

- **Effort**: Medium
- **Risk**: Low
