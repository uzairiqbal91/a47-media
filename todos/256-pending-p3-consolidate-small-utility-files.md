---
status: pending
priority: p3
issue_id: 256
tags: [code-review, simplicity]
dependencies: []
---

# Consolidate Small Utility Files into post-helpers.ts

## Problem Statement

Two new files (`oauth-tokens-storage.ts` at 6 lines, `linkedin-commentary-limit.ts` at 18 lines) each export a single constant/function. Their callers already import `post-helpers.ts`.

## Findings

- **Code simplicity reviewer**: Borderline over-extraction, could consolidate into existing shared module

## Proposed Solutions

### Option A: Move into post-helpers.ts (recommended)
Reduces file count by 2, eliminates navigation friction.
- **Effort**: Small
- **Risk**: None

### Option B: Keep separate
Maintains single-responsibility principle at file level.
- **Effort**: None

## Acceptance Criteria

- [ ] Utility functions consolidated or decision documented

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #117 code review | |
