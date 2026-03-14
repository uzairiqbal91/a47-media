---
status: pending
priority: p3
issue_id: "245"
tags: [code-review, quality, pr-116]
dependencies: []
---

# PublishModal uses deeply nested ternary for posted status

## Problem Statement

`src/components/library/PublishModal.tsx` lines 65-70 define 6 individual `*Posted` booleans, then lines 254-267 use a 6-level nested ternary to select the right one. This is fragile and grows with each new platform.

## Proposed Solution

Replace with: `const posted = postsByPlatform[platform]?.status === 'completed'`

Deletes ~20 LOC (6 booleans + ternary).

- **Effort**: Small (10 min)

## Acceptance Criteria
- [ ] Nested ternary replaced with direct lookup
- [ ] Individual `*Posted` booleans removed

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #116 code review | |
