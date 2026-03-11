---
status: pending
priority: p3
issue_id: "142"
tags: [code-review, quality, dead-code]
dependencies: []
---

# Dead --hover-color CSS Variable in Share Dropdown

## Problem Statement

`VideoLibraryGrid.tsx` sets `style={{ '--hover-color': platform.color }}` on the platform name span but no CSS rule or Tailwind class references `var(--hover-color)`. The `hoverBg` Tailwind class handles hover colors instead. Dead code in inline styles is confusing.

## Findings

- **Source**: TypeScript Reviewer, Code Simplicity Reviewer
- **File**: `src/components/video/VideoLibraryGrid.tsx`

## Proposed Solutions

### Option A: Remove the dead style prop
- **Effort**: Small | **Risk**: None

## Acceptance Criteria
- [ ] `--hover-color` style removed from platform name span

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-10 | Created from PR #97 code review | |
