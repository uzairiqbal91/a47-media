---
status: pending
priority: p3
issue_id: "203"
tags: [code-review, design-system, ai-videos, pr-105]
dependencies: []
---

# Hardcoded Green Colors in VideoCard Copy Success State

## Problem Statement

`VideoCard.tsx` lines 317-318 use `text-green-600 border-green-300 bg-green-50` for the "Copied!" state. Per CLAUDE.md design system rules, raw colors should use semantic tokens.

## Proposed Solutions

Replace with semantic tokens or a consistent success pattern from the design system.

- **Effort**: Small
- **Risk**: Low
